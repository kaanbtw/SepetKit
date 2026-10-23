import type { D1Database, D1Result } from "@cloudflare/workers-types";
import { createAuth } from "./auth";
import { inputJson,json,ownerGuard,operationalGuard,sessionGuard,revision,sqlNow,type Authority,type MerchantEnv,type MerchantContext,type SessionAuthority,type MerchantSelection } from "./contracts";
import { catalogDocument,clearDraftMappings,draftSummary,guardedBatch,handleProducts,pathname,publishCatalog } from "./catalog";
import { appearanceSnapshot,editorColumns,handleEditorRequest,livePublication,type AppearanceRow,type LiveDocumentRow } from "./editor";
import { isUuid,type StoreDocument } from "@sepetkit/contracts/editor-document";
import { EMBED_SCRIPT_VERSION, type MerchantView, type WorkspaceMerchant, type MerchantsResponse, type OnboardingFinishResponse } from "@sepetkit/contracts/merchant";
import { signToken,verifyToken } from "./token";
import { normalizeTimeZone } from "@sepetkit/contracts/date-time";
import { livePaymentsAllowed, PAYMENTS_ENABLED } from "./payment-policy";
import type { merchant } from "./db/schema";
import { gatedActivity, handleActivities } from "./activity";

type StoredMerchantView = Pick<typeof merchant.$inferSelect,
  "id" | "name" | "websiteUrl" | "currency" | "timeZone" | "privacyUrl" | "termsUrl" | "refundPolicyUrl" |
  "lastSeenAt" | "lastSeenScriptVersion" | "verifiedAt" | "status" | "publishedAt" | "siteRevision"
> & { draftRevision: number; liveRevision: number };
type Equal<Left, Right> = [Left] extends [Right] ? [Right] extends [Left] ? true : false : false;
type AssertTrue<Value extends true> = Value;
type MerchantViewParity = AssertTrue<Equal<StoredMerchantView, MerchantView>>;

type MerchantRow=MerchantView&AppearanceRow&LiveDocumentRow&{siteOrigin:string;draftRevision:number;liveRevision:number;liveSiteRevision:number};
const columns=`${editorColumns},time_zone AS timeZone,privacy_url AS privacyUrl,terms_url AS termsUrl,refund_policy_url AS refundPolicyUrl,last_seen_at AS lastSeenAt,last_seen_script_version AS lastSeenScriptVersion,status,published_at AS publishedAt`;
export function isPublicHost(host:string):boolean {if(host.startsWith('[')||!host.includes('.'))return false;const labels=host.split('.');if(labels.some(l=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)))return false;const suffix=labels.at(-1)??'';if(['local','localhost','internal','test','invalid','example'].includes(suffix))return false;if(/^\d+\.\d+\.\d+\.\d+$/.test(host)){const[a,b,c]=labels.map(Number);return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0&&[0,2].includes(c)))&&!(a===198&&([18,19].includes(b)||b===51&&c===100))&&!(a===203&&b===0&&c===113);}return /^[a-z]{2,63}$/.test(suffix)||suffix.startsWith('xn--');}
function policyUrl(input:unknown):string|null {
 if(input===undefined||input===null||input==='')return null;
 if(typeof input!=='string'||input.length>2048||/[\u0000-\u001f\u007f]/.test(input))throw new TypeError('invalid_policy_url');
 const url=new URL(input.trim());
 if(url.protocol!=='https:'||url.username||url.password||!isPublicHost(url.hostname))throw new TypeError('invalid_policy_url');
 return url.href;
}
function merchantDetails(b:Record<string,unknown>,env:MerchantEnv){if(typeof b.name!=='string'||!b.name.trim()||b.name.length>120||/[\u0000-\u001f\u007f]/.test(b.name)||typeof b.websiteUrl!=='string'||b.websiteUrl.length>2048||(b.currency!=='TRY'&&b.currency!=='USD'&&b.currency!=='EUR'))throw new TypeError('invalid_merchant');const u=new URL(b.websiteUrl),local=env.APP_ENV==='local'&&env.LOCAL_TEST_ACCOUNT==='1'&&['localhost','127.0.0.1'].includes(u.hostname);if(u.username||u.password||u.hash||u.protocol!=='https:'&&!(local&&u.protocol==='http:')||!local&&!isPublicHost(u.hostname))throw new TypeError('invalid_site');u.searchParams.delete('commerce_preview');return {name:b.name.trim(),websiteUrl:u.href,siteOrigin:u.origin,currency:b.currency,timeZone:normalizeTimeZone(b.timeZone),privacyUrl:policyUrl(b.privacyUrl),termsUrl:policyUrl(b.termsUrl),refundPolicyUrl:policyUrl(b.refundPolicyUrl)};}
function merchantView(row:MerchantRow):MerchantView {const{id,name,websiteUrl,currency,timeZone,privacyUrl,termsUrl,refundPolicyUrl,lastSeenAt,lastSeenScriptVersion,verifiedAt,status,publishedAt,siteRevision,draftRevision,liveRevision}=row;return {id,name,websiteUrl,currency,timeZone,privacyUrl,termsUrl,refundPolicyUrl,lastSeenAt,lastSeenScriptVersion,verifiedAt,status,publishedAt,siteRevision,draftRevision,liveRevision};}
export type WorkspaceUserRow = {
 id:string;name:string;email:string;image:string|null;emailVerified:number;onboardingCompletedAt:number|null;
};
export type MerchantReadResults = [D1Result<WorkspaceUserRow>,D1Result<MerchantRow & { role: "owner" | "staff" }>];
export function merchantReadStatements(db:D1Database,auth:SessionAuthority) {
 return [
  db.prepare(`SELECT id,name,email,image,email_verified AS emailVerified,onboarding_completed_at AS onboardingCompletedAt FROM user WHERE id=? AND ${sessionGuard}`).bind(auth.userId,auth.sessionId,auth.userId),
  db.prepare(`SELECT ${columns},CASE WHEN EXISTS(SELECT 1 FROM merchant_membership mm WHERE mm.merchant_id=merchant.id AND mm.user_id=? AND mm.role='owner') THEN 'owner' ELSE 'staff' END AS role FROM merchant WHERE ${operationalGuard} ORDER BY created_at,id`).bind(auth.userId,auth.userId,auth.sessionId)
 ];
}
export function merchantsResponse(results:MerchantReadResults):MerchantsResponse|null {
 const account=results[0].results[0];
 return account?{merchants:results[1].results.map((row):WorkspaceMerchant=>({...merchantView(row),role:row.role})),onboardingCompletedAt:account.onboardingCompletedAt}:null;
}
export function workspaceMerchantQuery(auth:SessionAuthority,requestedMerchantId:string|null):MerchantSelection {
 return {
  sql:`SELECT merchant.id FROM merchant WHERE ${operationalGuard} AND EXISTS(SELECT 1 FROM user WHERE user.id=? AND user.email_verified=1 AND user.email NOT LIKE '%.invalid' AND (user.onboarding_completed_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM merchant_membership mm WHERE mm.merchant_id=merchant.id AND mm.user_id=user.id AND mm.role='owner'))) ORDER BY (merchant.id=?) DESC,merchant.created_at,merchant.id LIMIT 1`,
  bindings:[auth.userId,auth.sessionId,auth.userId,requestedMerchantId]
 };
}
async function response(row:MerchantRow,env:MerchantEnv,status=200){return json({merchant:merchantView(row),embedCode:`<script src="${new URL(`/embed.js?v=${EMBED_SCRIPT_VERSION}`,env.AUTH_ORIGIN).href}" data-sepet-merchant="${row.id}" data-sepet-token="${await signToken(`sepet-embed-v1:${row.id}:${row.siteOrigin}`,env.BETTER_AUTH_SECRET)}" defer></script>`,draftSummary:await draftSummary(env.DB,row.id)},status);}
async function publicConfiguration(request:Request,env:MerchantEnv,seen:boolean):Promise<Response>{
 const origin=request.headers.get('origin'),url=new URL(request.url),conditional=request.headers.get('if-none-match');
 if(!origin)return json({error:'forbidden'},403);
 if(url.search.length>16384||conditional!==null&&conditional.length>4096)throw new RangeError('input_too_large');
 const reading=request.method==='GET'||request.method==='OPTIONS';
 if(seen&&request.method!=='POST'||!seen&&!['GET','POST','OPTIONS'].includes(request.method))return json({error:'method_not_allowed'},405);
 const allowed=reading?['merchantId','token','pathname','cartProducts','scriptVersion']:['pathname','cartProducts','scriptVersion'];
 for(const key of url.searchParams.keys())if(!allowed.includes(key)||url.searchParams.getAll(key).length!==1)throw new TypeError('invalid_query');
 const scriptVersion=url.searchParams.get('scriptVersion')??'1';
 if(!/^[1-9]\d{0,3}$/.test(scriptVersion)||!seen&&url.searchParams.has('scriptVersion')&&Number(scriptVersion)!==EMBED_SCRIPT_VERSION)throw new TypeError('invalid_script_version');
 const path=pathname(url.searchParams.get('pathname')??'/'),requestedCart=url.searchParams.get('cartProducts')??'';
 if(requestedCart.length>1849)throw new TypeError('invalid_cart_products');
 const requestedIds=requestedCart?requestedCart.split(','):[];
 if(requestedIds.length>50||requestedIds.some(id=>!isUuid(id)))throw new TypeError('invalid_cart_products');
 const cart=[...new Set(requestedIds.map(id=>id.toLowerCase()))].sort();
 let merchantId=url.searchParams.get('merchantId')??'',token=url.searchParams.get('token')??'',preview:string|undefined;
 if(!reading){
  if(request.headers.get('content-type')?.split(';')[0].trim()!=='text/plain')return json({error:'forbidden'},403);
  const reader=request.body?.getReader();if(!reader)return json({error:'invalid_input'},400);const buffer=new Uint8Array(1024);let length=0;
  try{while(true){const next=await reader.read();if(next.done)break;if(length+next.value.length>1024){await reader.cancel();throw new RangeError('input_too_large');}buffer.set(next.value,length);length+=next.value.length;}}finally{reader.releaseLock();}
  const match=/^([0-9a-f-]{36}):([0-9a-f]{64})(?::([\s\S]*))?$/.exec(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,length)));
  if(!match)return json({error:'not_found'},404);merchantId=match[1];token=match[2];preview=match[3];
  if(!seen&&preview===undefined)throw new TypeError('preview_required');
 }
 if(!isUuid(merchantId)||!/^[0-9a-f]{64}$/.test(token)||!await verifyToken(`sepet-embed-v1:${merchantId}:${origin}`,token,env.BETTER_AUTH_SECRET))return json({error:'not_found'},404);
 const headers=new Headers({'Access-Control-Allow-Origin':origin,'Access-Control-Expose-Headers':'ETag',Vary:'Origin','Cache-Control':'no-store'});
 if(seen){
  const installation=await env.DB.prepare('SELECT id,site_revision AS siteRevision FROM merchant WHERE id=? AND site_origin=?').bind(merchantId,origin).first<{id:string;siteRevision:number}>();
  if(!installation)return json({error:'not_found'},404);
  if(!(await env.EMBED_RATE_LIMIT.limit({key:merchantId})).success)return Response.json({error:'rate_limited'},{status:429,headers});
  const heartbeat=await env.DB.prepare(`UPDATE merchant SET last_seen_at=${sqlNow},last_seen_script_version=? WHERE id=? AND site_origin=? AND site_revision=? RETURNING id`).bind(Number(scriptVersion),installation.id,origin,installation.siteRevision).first<{id:string}>();
  return heartbeat?Response.json({ok:true},{headers}):Response.json({error:'not_found'},{status:404,headers});
 }
 const row=await env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND site_origin=?`).bind(merchantId,origin).first<MerchantRow>();if(!row)return json({error:'not_found'},404);
 if(!(await env.EMBED_RATE_LIMIT.limit({key:merchantId})).success)return Response.json({error:'rate_limited'},{status:429,headers});
 if(request.method==='OPTIONS'){
  const method=request.headers.get('access-control-request-method'),requestedHeaders=(request.headers.get('access-control-request-headers')??'').split(',').map(value=>value.trim().toLowerCase()).filter(Boolean);
  if(method!=='GET'||requestedHeaders.some(value=>value!=='if-none-match'))return Response.json({error:'forbidden'},{status:403,headers});
  headers.set('Access-Control-Allow-Methods','GET');headers.set('Access-Control-Allow-Headers','If-None-Match');headers.set('Access-Control-Max-Age','300');headers.set('Vary','Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
  return new Response(null,{status:204,headers});
 }
 let expiresAt:number|null=null;
 if(preview!==undefined){const p=/^sp1\.(\d+)\.(\d+)\.([0-9a-f]{64})$/.exec(preview);if(p&&Number(p[1])===row.siteRevision&&Number(p[2])>Date.now()&&Number(p[2])<=Date.now()+1800000&&await verifyToken(`sepet-preview-v1:${row.id}:${row.siteOrigin}:${row.siteRevision}:${p[2]}`,p[3],env.BETTER_AUTH_SECRET))expiresAt=Number(p[2]);}
 const payment=await env.DB.prepare(`SELECT coalesce(ps.checkout_enabled,0) AS enabled,cv.id AS credentialVersionId,coalesce(ps.mode,'test') AS mode,u.email_verified AS emailVerified FROM merchant m JOIN user u ON u.id=m.owner_user_id LEFT JOIN payment_setting ps ON ps.merchant_id=m.id LEFT JOIN payment_credential_version cv ON cv.id=ps.credential_version_id AND cv.merchant_id=m.id WHERE m.id=?`).bind(row.id).first<{enabled:number;credentialVersionId:string|null;mode:string;emailVerified:number}>();
 const visible=preview!==undefined?expiresAt!==null:row.status==='live'&&row.liveSiteRevision===row.siteRevision&&row.liveRevision>0;
 const document:StoreDocument=visible?await catalogDocument(env.DB,row.id,'live',path,cart):{version:1,storeName:row.name,currency:row.currency,products:[],bindings:[]};
 const live=livePublication(row,document),providerReady=Boolean(payment?.credentialVersionId),checkoutEnabled=PAYMENTS_ENABLED&&Boolean(payment?.enabled)&&providerReady&&(payment?.mode!=='live'||livePaymentsAllowed(env))&&Boolean(row.verifiedAt)&&Boolean(payment?.emailVerified)&&visible&&preview===undefined;
 const body=JSON.stringify({mode:visible?(preview!==undefined?'preview':'live'):'hidden',name:document.storeName,currency:document.currency,live,cartAppearance:appearanceSnapshot(row),hostname:new URL(origin).hostname,scriptVersion:2,checkoutEnabled,providerReady,publicationRevision:live.revision,siteRevision:row.siteRevision,...expiresAt!==null?{previewExpiresAt:expiresAt,previewTtlMs:Math.max(0,expiresAt-Date.now())}:{}});
 if(request.method==='GET'){
  const scope=[row.id,row.siteOrigin,row.siteRevision,row.liveSiteRevision,row.liveRevision,row.liveConfigPublishedAt,path,cart,row.cartAppearanceRevision,row.status,row.verifiedAt,payment?.enabled,payment?.credentialVersionId,payment?.mode,payment?.emailVerified];
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([scope,body])));
  const etag=`"${Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')}"`;
  headers.set('ETag',etag);headers.set('Cache-Control','private, max-age=0, must-revalidate');
  if(conditional?.split(',').some(value=>value.trim()==='*'||value.trim().replace(/^W\//,'')===etag))return new Response(null,{status:304,headers});
 }
 headers.set('Content-Type','application/json; charset=utf-8');
 return new Response(body,{headers});
}
export async function handleMerchantRequest(request:Request,env:MerchantEnv,_ctx:MerchantContext):Promise<Response|null>{
 const url=new URL(request.url);if(url.pathname==='/api/embed/seen'||url.pathname==='/api/embed/read'){try{return await publicConfiguration(request,env,url.pathname==='/api/embed/seen');}catch(e){if(e instanceof TypeError||e instanceof SyntaxError||e instanceof RangeError)return json({error:e instanceof RangeError?'input_too_large':'invalid_input'},e instanceof RangeError?413:400);throw e;}}
 if(url.pathname!=='/api/merchants'&&!url.pathname.startsWith('/api/merchants/'))return null;
 const match=/^\/api\/merchants(?:\/([^/]+)(?:\/(.*))?)?$/.exec(url.pathname);if(!match)return null;const merchantId=match[1],action=match[2]??'';if(['payments','orders','overview'].some(x=>action===x||action.startsWith(x+'/')))return null;
 if(url.origin!==env.AUTH_ORIGIN)return json({error:'not_found'},404);if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('origin')!==null&&request.headers.get('origin')!==env.AUTH_ORIGIN||request.method!=='GET'&&request.headers.get('origin')!==env.AUTH_ORIGIN)return json({error:'forbidden'},403);
 const session=await createAuth(env.DB,env.AUTH_ORIGIN,env.BETTER_AUTH_SECRET).api.getSession({headers:request.headers,query:{disableCookieCache:true}});if(!session)return json({error:'unauthenticated'},401);
 try{
 if(!merchantId){
 if(request.method==='GET'){
 const results=await env.DB.batch(merchantReadStatements(env.DB,{userId:session.user.id,sessionId:session.session.id})) as MerchantReadResults;
 const stores=merchantsResponse(results);if(!stores)return json({error:'unauthenticated'},401);
 return json(stores);
 }
 if(request.method!=='POST')return json({error:'not_found'},404);const details=merchantDetails(await inputJson(request,8192),env),id=crypto.randomUUID();const r=await env.DB.batch([
 env.DB.prepare(`INSERT INTO merchant(id,owner_user_id,name,website_url,site_origin,currency,time_zone,privacy_url,terms_url,refund_policy_url,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,${sqlNow},${sqlNow} WHERE ${sessionGuard}`).bind(id,session.user.id,details.name,details.websiteUrl,details.siteOrigin,details.currency,details.timeZone,details.privacyUrl,details.termsUrl,details.refundPolicyUrl,session.session.id,session.user.id),
 env.DB.prepare(`INSERT INTO merchant_membership SELECT id,owner_user_id,'owner',created_at FROM merchant WHERE id=? AND owner_user_id=? AND ${sessionGuard}`).bind(id,session.user.id,session.session.id,session.user.id),
 env.DB.prepare(`INSERT INTO catalog_state SELECT id,'draft',name,currency,'{}' FROM merchant WHERE id=? AND ${ownerGuard}`).bind(id,session.user.id,session.session.id),env.DB.prepare(`INSERT INTO catalog_state SELECT id,'live',name,currency,'{}' FROM merchant WHERE id=? AND ${ownerGuard}`).bind(id,session.user.id,session.session.id),
 env.DB.prepare(`INSERT INTO merchant_activity(id,merchant_id,actor_user_id,kind,category,subject,created_at) SELECT ?,id,?,'merchant.created','store',name,created_at FROM merchant WHERE id=? AND ${ownerGuard}`).bind(crypto.randomUUID(),session.user.id,id,session.user.id,session.session.id)]);if(r[0].meta.changes!==1)return json({error:'unauthenticated'},401);const row=await env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND ${ownerGuard}`).bind(id,session.user.id,session.session.id).first<MerchantRow>();return row?response(row,env,201):json({error:'unauthenticated'},401);
 }
 if(!isUuid(merchantId))return json({error:'not_found'},404);const a:Authority={merchantId,userId:session.user.id,sessionId:session.session.id};
 if(action==='activities')return request.method==='GET'?await handleActivities(env.DB,a,url.searchParams):json({error:'not_found'},404);
 if(action==='products'||action.startsWith('products/'))return await handleProducts(request,env.DB,a,action==='products'?undefined:action.slice(9));
 if(!action&&request.method==='GET'){
 const row=await env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND ${ownerGuard}`).bind(merchantId,a.userId,a.sessionId).first<MerchantRow>();
 if(!row)return json({error:'merchant_forbidden'},403);
 return response(row,env);
 }
 const row=await env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND ${ownerGuard}`).bind(merchantId,a.userId,a.sessionId).first<MerchantRow>();if(!row)return json({error:'merchant_forbidden'},403);
 if(action==='editor-session')return await handleEditorRequest(request,env,merchantId,'session');if(action.startsWith('editor/'))return await handleEditorRequest(request,env,merchantId,action.slice(7));
 if(!action&&request.method==='PATCH'){
 const b=await inputJson(request,8192),d=merchantDetails({...row,...b},env),expected=revision(b.expectedDraftRevision);const changedSite=d.siteOrigin!==row.siteOrigin;
 const changedDetails=d.name!==row.name||d.websiteUrl!==row.websiteUrl||d.currency!==row.currency||d.timeZone!==row.timeZone||d.privacyUrl!==row.privacyUrl||d.termsUrl!==row.termsUrl||d.refundPolicyUrl!==row.refundPolicyUrl;
 const saved=await guardedBatch(env.DB, a, "owner", expected, g=>[env.DB.prepare(`UPDATE merchant SET name=?,website_url=?,currency=?,time_zone=?,privacy_url=?,terms_url=?,refund_policy_url=?,site_revision=site_revision+?,site_origin=?,last_seen_at=CASE WHEN ? THEN NULL ELSE last_seen_at END,last_seen_script_version=CASE WHEN ? THEN NULL ELSE last_seen_script_version END,verified_at=CASE WHEN ? THEN NULL ELSE verified_at END,status=CASE WHEN ? THEN 'draft' ELSE status END,published_at=CASE WHEN ? THEN NULL ELSE published_at END WHERE id=? AND EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)`).bind(d.name,d.websiteUrl,d.currency,d.timeZone,d.privacyUrl,d.termsUrl,d.refundPolicyUrl,changedSite?1:0,d.siteOrigin,changedSite?1:0,changedSite?1:0,changedSite?1:0,changedSite?1:0,changedSite?1:0,merchantId,g),env.DB.prepare("UPDATE catalog_state SET store_name=?,currency=? WHERE merchant_id=? AND channel='draft' AND EXISTS(SELECT 1 FROM catalog_write_gate WHERE id=?)").bind(d.name,d.currency,merchantId,g),...(changedSite?clearDraftMappings(env.DB,merchantId,g):[]),...(changedDetails?[gatedActivity(env.DB,a,g,'merchant.updated',d.name,expected+1)]:[])]);if(!saved)return json({error:'stale_draft'},409);
 const updated=await env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND ${ownerGuard}`).bind(merchantId,a.userId,a.sessionId).first<MerchantRow>();return updated?response(updated,env):json({error:'merchant_forbidden'},403);
 }
 if(request.method==='GET'&&action==='publications'){const publications=await env.DB.prepare('SELECT revision,site_revision AS siteRevision,published_at AS publishedAt FROM catalog_publication WHERE merchant_id=? ORDER BY published_at DESC,revision DESC LIMIT 3').bind(merchantId).all();return json({publications:publications.results});}
 if(request.method!=='POST')return json({error:'not_found'},404);
 if(action==='verify'){
 const results=await env.DB.batch([
 env.DB.prepare(`UPDATE merchant SET verified_at=${sqlNow},updated_at=${sqlNow} WHERE id=? AND ${ownerGuard} AND site_revision=? AND verified_at IS NULL AND last_seen_at<=${sqlNow} AND last_seen_at>=${sqlNow}-120000 RETURNING ${columns}`).bind(merchantId,a.userId,a.sessionId,row.siteRevision),
 env.DB.prepare(`INSERT INTO merchant_activity(id,merchant_id,actor_user_id,kind,category,subject,created_at) SELECT ?,id,?,'site.verified','site',name,verified_at FROM merchant WHERE changes()=1 AND id=? AND ${ownerGuard} AND site_revision=? AND verified_at IS NOT NULL`).bind(crypto.randomUUID(),a.userId,merchantId,a.userId,a.sessionId,row.siteRevision),
 env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND ${ownerGuard} AND site_revision=? AND last_seen_at<=${sqlNow} AND last_seen_at>=${sqlNow}-120000`).bind(merchantId,a.userId,a.sessionId,row.siteRevision),
 ]);
 const verified=results[2].results[0] as MerchantRow|undefined;
 return json({merchant:merchantView(verified??row),draftSummary:await draftSummary(env.DB,merchantId),verified:Boolean(verified?.verifiedAt)});
 }
 if(!['onboarding/finish','preview','publish','rollback'].includes(action))return json({error:'not_found'},404);
 const b=await inputJson(request,4096);if(revision(b.siteRevision)!==row.siteRevision)return json({error:'stale_site'},409);
 if(action==='onboarding/finish'){
 const completed=await env.DB.prepare(`UPDATE user SET updated_at=CASE WHEN onboarding_completed_at IS NULL THEN ${sqlNow} ELSE updated_at END,onboarding_completed_at=coalesce(onboarding_completed_at,${sqlNow}) WHERE id=? AND ${sessionGuard} AND EXISTS(SELECT 1 FROM merchant WHERE id=? AND ${ownerGuard} AND site_revision=? AND (user.onboarding_completed_at IS NOT NULL OR verified_at IS NOT NULL)) RETURNING onboarding_completed_at AS onboardingCompletedAt`).bind(a.userId,a.sessionId,a.userId,merchantId,a.userId,a.sessionId,row.siteRevision).first<OnboardingFinishResponse>();
 if(completed)return json(completed);
 const current=await env.DB.prepare(`SELECT site_revision AS siteRevision FROM merchant WHERE id=? AND ${ownerGuard}`).bind(merchantId,a.userId,a.sessionId).first<{siteRevision:number}>();if(!current)return json({error:'merchant_forbidden'},403);
 return json({error:current.siteRevision!==row.siteRevision?'stale_site':'installation_not_verified'},409);
 }
 if(action==='preview'){const expiresAt=Date.now()+1800000,token=await signToken(`sepet-preview-v1:${row.id}:${row.siteOrigin}:${row.siteRevision}:${expiresAt}`,env.BETTER_AUTH_SECRET),u=new URL(row.websiteUrl);u.searchParams.set('commerce_preview',`sp1.${row.siteRevision}.${expiresAt}.${token}`);return json({previewUrl:u.href,expiresAt});}
 if(action==='publish'||action==='rollback'){const expected=revision(b.expectedDraftRevision),target=action==='rollback'?revision(b.publicationRevision):undefined;const ok=await publishCatalog(env.DB,a,expected,row.siteRevision,target);if(!ok&&!(target===undefined&&row.liveRevision===expected&&row.draftRevision===expected))return json({error:row.draftRevision!==expected?'stale_draft':'installation_not_verified'},409);const updated=await env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND ${ownerGuard}`).bind(merchantId,a.userId,a.sessionId).first<MerchantRow>();return updated?response(updated,env):json({error:'merchant_forbidden'},403);}
 return json({error:'not_found'},404);
 }catch(e){if(e instanceof TypeError||e instanceof SyntaxError||e instanceof RangeError)return json({error:e instanceof RangeError?'input_too_large':'invalid_input'},e instanceof RangeError?413:400);throw e;}
}

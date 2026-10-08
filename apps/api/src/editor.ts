import type { Authority, MerchantEnv } from "./contracts";
import { inputJson,json,ownerGuard,record,revision,sqlNow } from "./contracts";
import { createAuth } from "./auth";
import { isUuid,type EditorReadResponse,type EditorSessionResponse,type StoreDocument,type LivePublication } from "@sepetkit/contracts/editor-document";
import { catalogDocument,pathname,parseBindings,publishCatalog,saveMapping } from "./catalog";
import { signToken,verifyToken } from "./token";
import { canonicalCartAppearance,parseAppearanceSnapshot,parseCartAppearance,type AppearanceSnapshot } from "@sepetkit/contracts/cart-appearance";
type Claims={merchantId:string;ownerUserId:string;sessionId:string;siteOrigin:string;siteRevision:number;channelId:string;issuedAt:number;expiresAt:number};
export type AppearanceRow={id:string;cartAppearance:string;cartAppearanceRevision:number};
export function appearanceSnapshot(row:AppearanceRow):AppearanceSnapshot{return parseAppearanceSnapshot({merchantId:row.id,revision:row.cartAppearanceRevision,appearance:JSON.parse(row.cartAppearance)});}
type EditorRow=AppearanceRow&{name:string;currency:StoreDocument['currency'];websiteUrl:string;siteOrigin:string;siteRevision:number;draftRevision:number;liveRevision:number;liveSiteRevision:number;liveConfigPublishedAt:number|null;verifiedAt:number|null;status:string};
export const editorColumns="id,name,currency,website_url AS websiteUrl,site_origin AS siteOrigin,site_revision AS siteRevision,draft_revision AS draftRevision,live_revision AS liveRevision,live_site_revision AS liveSiteRevision,live_config_published_at AS liveConfigPublishedAt,verified_at AS verifiedAt,cart_appearance AS cartAppearance,cart_appearance_revision AS cartAppearanceRevision";
export type LiveDocumentRow=Pick<EditorRow,'name'|'currency'|'siteRevision'|'liveRevision'|'liveSiteRevision'|'liveConfigPublishedAt'>;
export function livePublication(row:LiveDocumentRow,document:StoreDocument):LivePublication{return row.liveSiteRevision!==row.siteRevision?{siteRevision:row.siteRevision,revision:0,publishedAt:null,document:{...document,products:[],bindings:[]}}:{siteRevision:row.siteRevision,revision:row.liveRevision,publishedAt:row.liveConfigPublishedAt,document};}
async function tokenClaims(token:unknown,secret:string):Promise<Claims|null>{
 if(typeof token!=='string'||token.length>4096)return null;const match=/^se1\.([A-Za-z0-9_-]+)\.([0-9a-f]{64})$/.exec(token);if(!match||!await verifyToken(`sepet-editor-v1:${match[1]}`,match[2],secret))return null;
 try{const c=record(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(match[1].replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0)))));if(!isUuid(c.merchantId)||!isUuid(c.channelId)||typeof c.ownerUserId!=='string'||typeof c.sessionId!=='string'||typeof c.siteOrigin!=='string')return null;const siteRevision=revision(c.siteRevision),issuedAt=revision(c.issuedAt),expiresAt=revision(c.expiresAt);if(expiresAt<=Date.now()||issuedAt>Date.now()||expiresAt<=issuedAt||expiresAt-issuedAt>900000)return null;return {merchantId:c.merchantId,ownerUserId:c.ownerUserId,sessionId:c.sessionId,siteOrigin:c.siteOrigin,siteRevision,channelId:c.channelId,issuedAt,expiresAt};}catch{return null;}
}
async function state(env:MerchantEnv,a:Authority,path:string,expiresAt:number,publishedRevision?:number):Promise<EditorReadResponse|null>{const row=await env.DB.prepare(`SELECT ${editorColumns},status FROM merchant WHERE id=? AND ${ownerGuard}`).bind(a.merchantId,a.userId,a.sessionId).first<EditorRow>();if(!row||publishedRevision!==undefined&&(row.status!=='live'||row.liveRevision!==publishedRevision||row.liveSiteRevision!==row.siteRevision||row.verifiedAt===null))return null;const draft=await catalogDocument(env.DB,a.merchantId,'draft',path),live=await catalogDocument(env.DB,a.merchantId,'live',path);return {draft:{siteRevision:row.siteRevision,revision:row.draftRevision,document:draft},live:livePublication(row,live),cartAppearance:appearanceSnapshot(row),expiresAt};}
export async function handleEditorRequest(request:Request,env:MerchantEnv,merchantId:string,action:string):Promise<Response>{
 if(request.method!=='POST'||request.headers.get('origin')!==env.AUTH_ORIGIN)return json({error:'editor_forbidden'},403);
 const session=await createAuth(env.DB,env.AUTH_ORIGIN,env.BETTER_AUTH_SECRET).api.getSession({headers:request.headers});if(!session)return json({error:'unauthenticated'},401);
 const a:Authority={merchantId,userId:session.user.id,sessionId:session.session.id},body=await inputJson(request);
 const row=await env.DB.prepare(`SELECT ${editorColumns},status FROM merchant WHERE id=? AND ${ownerGuard}`).bind(merchantId,a.userId,a.sessionId).first<EditorRow>();if(!row)return json({error:'editor_forbidden'},403);
 if(action==='session'){
 if(Object.keys(body).some(key=>!['siteRevision','channelId'].includes(key)))throw new TypeError('invalid_input');
 if(!isUuid(body.channelId)||revision(body.siteRevision)!==row.siteRevision)return json({error:'stale_site'},409);const issuedAt=Date.now(),expiresAt=Math.min(issuedAt+900000,new Date(session.session.expiresAt).getTime());
 const claims:Claims={merchantId,ownerUserId:a.userId,sessionId:a.sessionId,siteOrigin:row.siteOrigin,siteRevision:row.siteRevision,channelId:body.channelId,issuedAt,expiresAt};let binary='';for(const byte of new TextEncoder().encode(JSON.stringify(claims)))binary+=String.fromCharCode(byte);const payload=btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');return json({token:`se1.${payload}.${await signToken(`sepet-editor-v1:${payload}`,env.BETTER_AUTH_SECRET)}`,merchantId,siteOrigin:row.siteOrigin,websiteUrl:row.websiteUrl,issuedAt,expiresAt} satisfies EditorSessionResponse);
 }
 const claims=await tokenClaims(body.token,env.BETTER_AUTH_SECRET);if(!claims||claims.merchantId!==merchantId||claims.ownerUserId!==a.userId||claims.sessionId!==a.sessionId)return json({error:'editor_forbidden'},403);if(claims.siteOrigin!==row.siteOrigin||claims.siteRevision!==row.siteRevision)return json({error:'stale_site'},409);
 const allowed=action==='save'?['token','pathname','expectedDraftRevision','bindings']:action==='appearance-save'?['token','pathname','expectedRevision','appearance']:action==='publish'?['token','pathname','expectedDraftRevision']:['token','pathname'];
 if(Object.keys(body).some(key=>!allowed.includes(key)))throw new TypeError('invalid_input');
 const path=pathname(body.pathname??'/');if(action==='check')return json({expiresAt:claims.expiresAt});
 if(action==='appearance-save'){
 const expected=revision(body.expectedRevision),appearance=canonicalCartAppearance(parseCartAppearance(body.appearance));
 const saved=await env.DB.prepare(`UPDATE merchant SET cart_appearance_revision=cart_appearance_revision+CASE WHEN cart_appearance=? THEN 0 ELSE 1 END,cart_appearance=? WHERE id=? AND ${ownerGuard} AND cart_appearance_revision=? AND site_origin=? AND site_revision=? AND ?>${sqlNow} RETURNING id`).bind(appearance,appearance,merchantId,a.userId,a.sessionId,expected,claims.siteOrigin,claims.siteRevision,claims.expiresAt).first<{id:string}>();
 if(!saved)return json({error:'stale_appearance'},409);
 }
 if(action==='save'||action==='publish'){
 const expected=revision(body.expectedDraftRevision);const extra=`AND site_origin=? AND site_revision=? AND ?>${sqlNow}`,values=[claims.siteOrigin,claims.siteRevision,claims.expiresAt];
 if(action==='publish'&&row.liveRevision===expected&&row.liveSiteRevision===claims.siteRevision&&row.status==='live'&&row.verifiedAt!==null){
  const current=await state(env,a,path,claims.expiresAt,expected);
  if(current?.live.revision===expected&&current.live.siteRevision===claims.siteRevision&&current.live.publishedAt!==null&&claims.expiresAt>Date.now())return json({...current,outcome:'already-published'});
  return json({error:'stale_draft'},409);
 }
 const saved=action==='save'?await saveMapping(env.DB,a,expected,path,parseBindings(body.bindings,path),extra,values):await publishCatalog(env.DB,a,expected,claims.siteRevision,undefined,extra,values);
 if(!saved){const current=await state(env,a,path,claims.expiresAt);return json({error:row.draftRevision!==expected?'stale_draft':action==='publish'?'installation_not_verified':'stale_draft',...(current?{draft:current.draft}:{})},409);}
 }
 if(!['read','save','appearance-save','publish'].includes(action))return json({error:'not_found'},404);const result=await state(env,a,path,claims.expiresAt);return result?json({...result,...action==='publish'?{outcome:'published'}:{}}):json({error:'editor_forbidden'},403);
}
export async function handleCartAppearanceRequest(request:Request,env:MerchantEnv,merchantId:string):Promise<Response>{
 const session=await createAuth(env.DB,env.AUTH_ORIGIN,env.BETTER_AUTH_SECRET).api.getSession({headers:request.headers});if(!session)return json({error:'unauthenticated'},401);const a:Authority={merchantId,userId:session.user.id,sessionId:session.session.id};
 const columns="id,cart_appearance AS cartAppearance,cart_appearance_revision AS cartAppearanceRevision";
 if(request.method==='POST'||request.method==='PUT'){
 if(request.headers.get('origin')!==env.AUTH_ORIGIN)return json({error:'appearance_forbidden'},403);const b=await inputJson(request,4096);if(Object.keys(b).some(key=>!['expectedRevision','appearance'].includes(key)))throw new TypeError('invalid_input');const expected=revision(b.expectedRevision),appearance=canonicalCartAppearance(parseCartAppearance(b.appearance));
 const saved=await env.DB.prepare(`UPDATE merchant SET cart_appearance_revision=cart_appearance_revision+CASE WHEN cart_appearance=? THEN 0 ELSE 1 END,cart_appearance=? WHERE id=? AND ${ownerGuard} AND cart_appearance_revision=? RETURNING ${columns}`).bind(appearance,appearance,merchantId,a.userId,a.sessionId,expected).first<AppearanceRow>();if(saved)return json(appearanceSnapshot(saved));
 }
 const current=await env.DB.prepare(`SELECT ${columns} FROM merchant WHERE id=? AND ${ownerGuard}`).bind(merchantId,a.userId,a.sessionId).first<AppearanceRow>();if(!current)return json({error:'appearance_forbidden'},403);return request.method==='GET'?json(appearanceSnapshot(current)):json({error:'stale_appearance',current:appearanceSnapshot(current)},409);
}

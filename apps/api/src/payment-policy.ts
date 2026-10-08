export function livePaymentsAllowed(env: Readonly<{ APP_ENV?: string; ALLOW_LIVE_PAYMENTS?: string }>): boolean {
  return env.APP_ENV === "production" && env.ALLOW_LIVE_PAYMENTS === "1";
}

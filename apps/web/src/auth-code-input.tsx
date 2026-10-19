import { InputOTP, REGEXP_ONLY_DIGITS } from "@heroui/react";

export function AuthCodeInput({ pending, value, onChange }: { pending: boolean; value: string; onChange: (value: string) => void }) {
  return <InputOTP className="auth-otp" id="otp" name="otp" autoComplete="one-time-code" inputMode="numeric" pattern={REGEXP_ONLY_DIGITS} minLength={6} maxLength={6} required autoFocus isDisabled={pending} value={value} onChange={onChange} aria-describedby="otp-hint">
    <InputOTP.Group>
      {[0, 1, 2, 3, 4, 5].map(index => <InputOTP.Slot key={index} index={index} />)}
    </InputOTP.Group>
  </InputOTP>;
}

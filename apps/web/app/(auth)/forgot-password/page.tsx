import { AuthShell } from '../../../features/auth/auth-shell';
import { RecoveryForm } from '../../../features/auth/recovery-form';

export default function ForgotPasswordPage() {
  return <AuthShell mode="recovery" recoveryTitle="بازیابی رمز عبور">
    <RecoveryForm />
  </AuthShell>;
}

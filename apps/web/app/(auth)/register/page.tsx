import { AuthShell } from '../../../features/auth/auth-shell';
import { RegistrationForm } from '../../../features/auth/registration-form';
export const metadata = { title: 'ثبت‌نام | CIN+' };

export default function Page() {
  return <AuthShell mode="register"><RegistrationForm /></AuthShell>;
}

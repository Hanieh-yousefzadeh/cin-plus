import { AuthShell } from '../../../features/auth/auth-shell';
import { LoginForm } from '../../../features/auth/login-form';
export const metadata = { title: 'ورود | CIN+' };

export default function Page() {
  return <AuthShell mode="login"><LoginForm /></AuthShell>;
}

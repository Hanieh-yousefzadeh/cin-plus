import type { ReactNode } from 'react';
import styles from '../../features/auth/auth-standalone.module.css';

export default function AuthenticationLayout({ children }: { children: ReactNode }) {
  return <div dir="rtl" lang="fa" className={`flex h-dvh flex-col overflow-hidden ${styles.backdrop}`}>{children}</div>;
}

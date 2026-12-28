import type { Metadata } from 'next';
import { ProfileView } from '../../../features/profile/profile-view';

export const metadata: Metadata = { title: 'پروفایل کاربری | CIN+' };

export default function Page() {
  return <>
    <ProfileView />
  </>;
}

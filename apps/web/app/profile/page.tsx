import type { Metadata } from 'next';
import { HomeFooter } from '../../components/home-footer';
import { HomeHeader } from '../../components/home-header';
import { ProfileView } from '../../features/profile/profile-view';

export const metadata: Metadata = { title: 'پروفایل کاربری | CIN+' };

export default function Page() {
  return <div className="flex min-h-dvh flex-col">
    <HomeHeader />
    <ProfileView />
    <div className="w-full">
      <HomeFooter />
    </div>
  </div>;
}

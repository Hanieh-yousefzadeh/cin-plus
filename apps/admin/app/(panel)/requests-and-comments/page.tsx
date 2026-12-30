import { FeedbackPage } from '../../../features/feedback/feedback-page';

export default async function RequestsAndCommentsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <FeedbackPage query={await searchParams} />;
}

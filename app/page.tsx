import type { Metadata } from 'next';
import LandingPage from './landing/LandingPage';

export const metadata: Metadata = {
  title: 'Mehmaan | AI-powered hospitality',
  description: 'Multilingual voice assistants that connect guest requests, hotel teams and robot-assisted delivery.',
};

export default function Page() {
  return <LandingPage />;
}

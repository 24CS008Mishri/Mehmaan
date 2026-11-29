import type { Metadata } from 'next';
import './mehmaan.css';

export const metadata: Metadata = {
  title: 'Mehmaan',
  description: 'Voice-first front desk for Indian budget hotels',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}


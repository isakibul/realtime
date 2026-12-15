import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'PulseChat — Realtime Messaging',
  description:
    'Full-stack realtime chat application with authentication, rooms, and direct messages.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className="h-full antialiased dark">
      <body className="min-h-full bg-[#0b0f19] text-slate-100 font-sans">
        {children}
      </body>
    </html>
  );
}

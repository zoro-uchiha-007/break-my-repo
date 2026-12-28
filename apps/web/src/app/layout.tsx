import type { Metadata } from 'next';
import { JetBrains_Mono, Space_Grotesk } from 'next/font/google';
import './globals.css';

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Break My Repo — Find the Planted Bug',
  description:
    'A code-forensics game. One realistic bug is planted per snippet—race the clock, use hints sparingly, and share your score. Zero uploads, zero code execution.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans antialiased min-h-screen forensic-grid selection:bg-amber-500/30 selection:text-amber-100">
        {children}
      </body>
    </html>
  );
}

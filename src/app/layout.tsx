import type { Metadata } from 'next';
import { Cinzel, Playfair_Display, Space_Grotesk, Instrument_Serif, JetBrains_Mono } from 'next/font/google';
import { ClerkProvider } from '@clerk/nextjs';
import { Analytics } from '@vercel/analytics/next';
import { Toaster } from '@/components/ui/sonner';
import './globals.css';

export const maxDuration = 60;

const cinzel = Cinzel({
  variable: '--font-cinzel',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
});

const playfair = Playfair_Display({
  variable: '--font-playfair',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  style: ['normal', 'italic'],
});

const spaceGrotesk = Space_Grotesk({
  variable: '--font-plus-jakarta',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
});

const instrumentSerif = Instrument_Serif({
  variable: '--font-instrument-serif',
  subsets: ['latin'],
  weight: ['400'],
  style: ['normal', 'italic'],
});

const jetbrainsMono = JetBrains_Mono({
  variable: '--font-jetbrains-mono',
  subsets: ['latin'],
  weight: ['400', '500', '700'],
});

export const metadata: Metadata = {
  title: 'Hangout — Outing Planning Platform',
  description: 'Coordinate locations, budgets, and activities, and let AI generate your group outing itineraries.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider>
      <html
        lang="en"
        className={`${cinzel.variable} ${playfair.variable} ${spaceGrotesk.variable} ${instrumentSerif.variable} ${jetbrainsMono.variable} h-full antialiased`}
      >
        <head>
          <link rel="preconnect" href="https://server.arcgisonline.com" crossOrigin="anonymous" />
          <link rel="preconnect" href="https://services.arcgisonline.com" crossOrigin="anonymous" />
        </head>
        <body className="min-h-full flex flex-col bg-background text-foreground font-sans overflow-x-clip">
          {children}
          <Toaster theme="dark" richColors position="bottom-right" />
          <Analytics />
        </body>
      </html>
    </ClerkProvider>
  );
}


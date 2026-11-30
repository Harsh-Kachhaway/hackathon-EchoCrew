import "./globals.css";

export const metadata = {
  title: "EchoCrew — Multilingual Voice Task Workspace",
  description: "Multilingual voice-first task assignment and two-way team communication.",
  applicationName: "EchoCrew",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/logo.svg", type: "image/svg+xml" },
    ],
    shortcut: "/logo.svg",
    apple: "/logo.svg",
  },
  openGraph: {
    title: "EchoCrew — Multilingual Voice Task Workspace",
    description: "Speak once, assign translated tasks to every crew member, and collaborate in real time.",
    type: "website",
    images: [{ url: "/logo.svg", alt: "EchoCrew Logo" }],
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

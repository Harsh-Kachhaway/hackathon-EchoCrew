import "./globals.css";

export const metadata = {
  title: "VoiceFlow — Multilingual Voice Task Workspace",
  description: "Multilingual voice-first task capture, JSON formatting, and team tracking PWA.",
  manifest: "/manifest.json",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

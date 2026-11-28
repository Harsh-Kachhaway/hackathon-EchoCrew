import "./globals.css";

export const metadata = {
  title: "Voice Task PWA",
  description: "Zero-key multilingual voice-first task capture and tracking PWA.",
  manifest: "/manifest.json",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
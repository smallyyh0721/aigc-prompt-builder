import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Frame Relay",
  description: "Extract 8-16 video frames from local files or public URLs."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}

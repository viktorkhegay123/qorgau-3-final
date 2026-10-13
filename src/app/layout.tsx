import type { Metadata, Viewport } from "next";
import { CloudAuthProvider } from "@/context/CloudAuthContext";
import { DebugModeProvider } from "@/context/DebugModeContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { ThemeProvider } from "@/context/ThemeContext";
import "./globals.css";

export const metadata: Metadata = {
  title: "Qorgau — acoustic monitoring",
  description:
    "Acoustic monitoring of protected natural areas. The sensors hear what should not be in the forest.",
};

export const viewport: Viewport = {
  themeColor: "#1C1C1E",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("qorgau.theme.v1");if(!t){t=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}document.documentElement.classList.remove("dark","light");document.documentElement.classList.add(t);document.documentElement.style.colorScheme=t;}catch(e){}})();`,
          }}
        />
      </head>
      <body className="font-sans antialiased">
        <ThemeProvider>
          <LanguageProvider>
            <DebugModeProvider>
              <CloudAuthProvider>{children}</CloudAuthProvider>
            </DebugModeProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}


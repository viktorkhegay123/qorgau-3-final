import type { Metadata, Viewport } from "next";
import { ThemeProvider } from "@/context/ThemeContext";
import "./globals.css";

export const metadata: Metadata = {
  title: "Qorgau — акустический мониторинг",
  description:
    "Акустический мониторинг особо охраняемых природных территорий. Датчики слышат то, чего в лесу быть не должно.",
};

export const viewport: Viewport = {
  themeColor: "#1C1C1E",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("qorgau.theme.v1");if(!t){t=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}document.documentElement.classList.remove("dark","light");document.documentElement.classList.add(t);document.documentElement.style.colorScheme=t;}catch(e){}try{localStorage.removeItem("qorgau.purge_fake_defaults.v2");localStorage.removeItem("qorgau_devices");localStorage.removeItem("qorgau.devices");localStorage.removeItem("devices");var k="qorgau.devices.v1";var raw=localStorage.getItem(k);if(raw){var arr=JSON.parse(raw);if(Array.isArray(arr)){var fakes=["большое алматинское","медеу","кимасар","бутаковск","кок-жайляу","кок жайляу","проходное"];var rem=[];var removedIds={};for(var i=0;i<arr.length;i++){var it=arr[i];var n=it&&it.name?String(it.name).toLowerCase():"";var isF=false;for(var j=0;j<fakes.length;j++){if(n.indexOf(fakes[j])!==-1){isF=true;break;}}if(isF){if(it&&it.id)removedIds[String(it.id).toUpperCase()]=true;}else{rem.push(it);}}if(Object.keys(removedIds).length>0||rem.length!==arr.length){localStorage.setItem(k,JSON.stringify(rem));var rk="qorgau.readings.v1";var rRaw=localStorage.getItem(rk);if(rRaw){var rMap=JSON.parse(rRaw);for(var rid in removedIds){delete rMap[rid];}localStorage.setItem(rk,JSON.stringify(rMap));}}}}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="font-sans antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}


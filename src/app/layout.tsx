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
            __html: `(function(){try{var t=localStorage.getItem("qorgau.theme.v1");if(!t){t=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}document.documentElement.classList.remove("dark","light");document.documentElement.classList.add(t);document.documentElement.style.colorScheme=t;}catch(e){}try{localStorage.removeItem("qorgau.purge_fake_defaults.v2");localStorage.removeItem("qorgau.purge_fake_defaults.v1");localStorage.removeItem("qorgau.purge_fake_defaults");localStorage.removeItem("qorgau_devices");localStorage.removeItem("qorgau.devices");localStorage.removeItem("devices");var coords=[[43.0561,76.9848],[43.1571,77.0574],[43.1348,77.0812],[43.1689,77.1204],[43.1402,77.0208],[43.0912,76.8931]];var fakes=["большое алматинское","алматинское ущелье","медеу","кимасар","бутаковск","кок-жайляу","кок жайляу","кокжайляу","проходное"];var fakeIds={"QRG-001":1,"QRG-002":1,"QRG-003":1,"QRG-004":1,"QRG-005":1,"QRG-006":1};var k="qorgau.devices.v1";var raw=localStorage.getItem(k);var removedIds={};var remainingIds={};if(raw){var arr=JSON.parse(raw);if(Array.isArray(arr)){var rem=[];for(var i=0;i<arr.length;i++){var it=arr[i];if(!it||typeof it!=="object")continue;if(it.origin==="board"){rem.push(it);if(it.id)remainingIds[String(it.id).toUpperCase()]=true;continue;}var n=it.name?String(it.name).toLowerCase():"";var isF=false;for(var j=0;j<fakes.length;j++){if(n.indexOf(fakes[j])!==-1){isF=true;break;}}var lat=Number(it.lat);var lng=Number(it.lng);if(!isF&&!isNaN(lat)&&!isNaN(lng)){for(var c=0;c<coords.length;c++){if(Math.abs(lat-coords[c][0])<0.001&&Math.abs(lng-coords[c][1])<0.001){isF=true;break;}}}var id=it.id?String(it.id).toUpperCase():"";if(isF){if(id)removedIds[id]=true;}else{rem.push(it);if(id)remainingIds[id]=true;}}if(Object.keys(removedIds).length>0||rem.length!==arr.length){localStorage.setItem(k,JSON.stringify(rem));}}}var idsToPurge={};for(var r in removedIds){idsToPurge[r]=true;}for(var f in fakeIds){if(!remainingIds[f]){idsToPurge[f]=true;}}if(Object.keys(idsToPurge).length>0){var rk="qorgau.readings.v1";var rRaw=localStorage.getItem(rk);if(rRaw){var rMap=JSON.parse(rRaw);if(rMap&&typeof rMap==="object"){var rChanged=false;for(var pid in idsToPurge){if(pid in rMap){delete rMap[pid];rChanged=true;}}if(rChanged)localStorage.setItem(rk,JSON.stringify(rMap));}}var ek="qorgau.events.v1";var eRaw=localStorage.getItem(ek);if(eRaw){var eArr=JSON.parse(eRaw);if(Array.isArray(eArr)){var eRem=eArr.filter(function(e){var did=e&&e.deviceId?String(e.deviceId).toUpperCase():"";return !idsToPurge[did];});if(eRem.length!==eArr.length)localStorage.setItem(ek,JSON.stringify(eRem));}}var bk="qorgau.bindings.v1";var bRaw=localStorage.getItem(bk);if(bRaw){var bMap=JSON.parse(bRaw);if(bMap&&typeof bMap==="object"){var bChanged=false;for(var bKey in bMap){var bVal=String(bMap[bKey]).toUpperCase();if(idsToPurge[bVal]){delete bMap[bKey];bChanged=true;}}if(bChanged)localStorage.setItem(bk,JSON.stringify(bMap));}}}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="font-sans antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}


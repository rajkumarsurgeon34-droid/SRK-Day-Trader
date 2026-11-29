// Adds notification permission and keeps the screen-on option for the generated Android project.
const fs = require("fs"), path = require("path");
const mf = path.join(__dirname, "..", "android", "app", "src", "main", "AndroidManifest.xml");
let s = fs.readFileSync(mf, "utf8");
for (const p of ["android.permission.POST_NOTIFICATIONS", "android.permission.VIBRATE", "android.permission.INTERNET"]) {
  if (!s.includes(p)) s = s.replace("</manifest>", `    <uses-permission android:name="${p}" />\n</manifest>`);
}
fs.writeFileSync(mf, s);
console.log("Manifest permissions set");

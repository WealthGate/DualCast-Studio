const { execFileSync } = require("node:child_process");
if (process.platform === "win32") {
  execFileSync("dotnet", ["build", "native/asio/OpenChurch.Asio.csproj", "-c", "Release", "-o", "assets/asio"], { stdio: "inherit" });
  const names = JSON.parse(execFileSync("assets/asio/OpenChurch.Asio.exe", ["list"], { encoding: "utf8", timeout: 10000 }));
  if (!Array.isArray(names)) throw Error("ASIO driver enumeration failed.");
}

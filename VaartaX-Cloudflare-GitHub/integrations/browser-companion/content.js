(() => {
  if (document.getElementById("vaartax-meeting-companion")) return;
  const provider = location.hostname.includes("meet.google") ? "google-meet" : location.hostname.includes("teams.microsoft") ? "microsoft-teams" : location.hostname.includes("zoom") ? "zoom" : "webex";
  const button = document.createElement("button");
  button.id = "vaartax-meeting-companion";
  button.textContent = "Open VaartaX";
  button.title = "Open VaartaX meeting intelligence";
  Object.assign(button.style, {
    position: "fixed", right: "18px", bottom: "82px", zIndex: "2147483647",
    minHeight: "42px", padding: "0 16px", border: "1px solid rgba(255,255,255,.35)",
    borderRadius: "13px", color: "#160d27", background: "linear-gradient(135deg,#d8cbff,#a98aff 58%,#ff9f96)",
    boxShadow: "0 12px 35px rgba(34,20,58,.35)", font: "700 13px system-ui,sans-serif", cursor: "pointer"
  });
  button.addEventListener("click", () => window.open(`https://vaartax.vaartax84.workers.dev/?source=${encodeURIComponent(provider)}`, "_blank", "noopener,noreferrer"));
  document.documentElement.appendChild(button);
})();

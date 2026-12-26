// Self-hosted Mermaid init (no external CDN — works on enterprise/offline).
// Renders every ```mermaid block (Material emits <pre class="mermaid">).
(function () {
  function render() {
    var m = window.mermaid;
    if (!m || typeof m.run !== "function") return;
    try {
      m.initialize({ startOnLoad: false, securityLevel: "loose" });
      m.run({ querySelector: ".mermaid:not([data-processed])" });
    } catch (e) {
      console.error("mermaid render failed", e);
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", render);
  } else {
    render();
  }
})();

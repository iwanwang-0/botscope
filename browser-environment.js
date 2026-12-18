"use strict";

const BrowserEnvironment = (() => {
  function readWebdriver(browserNavigator) {
    let value;
    try {
      value = browserNavigator?.webdriver;
    } catch {
      return "unavailable";
    }
    if (value === true) return "declared";
    if (value === false) return "notObserved";
    return "unavailable";
  }

  return { readWebdriver };
})();

if (typeof module !== "undefined" && module.exports) module.exports = BrowserEnvironment;

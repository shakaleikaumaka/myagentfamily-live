// SPDX-License-Identifier: GPL-3.0-or-later
// ʻŌlelo bridge (lang.js) native hook for My Agent Family.
// Loaded as a tiny synchronous local script BEFORE async lang.js so window.oleloNative
// is always in place before lang.js reads stored choices or renders its 🌐 globe.
// lang.js language codes: 'en' · 'zh-CN' · 'th' (all three driven by our own i18n, never Google).
(function () {
  'use strict';
  if (window.oleloNative) return;
  window.oleloNative = {
    base: 'en',
    langs: ['en', 'zh-CN', 'th'],
    set: function (c) {
      var l = c === 'zh-CN' || c === 'zh' ? 'zh' : c === 'th' ? 'th' : 'en';
      if (typeof window.__mafSetLang === 'function') {
        window.__mafSetLang(l, { fromBridge: true });
      } else {
        window.__mafLangWant = { lang: l };
      }
    }
  };
})();

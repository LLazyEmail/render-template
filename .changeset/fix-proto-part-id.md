---
"@llazyemail/render-template": patch
---

Fix rendering of a part whose id is `__proto__`, so its HTML is passed to `compose` instead of being lost (#54).

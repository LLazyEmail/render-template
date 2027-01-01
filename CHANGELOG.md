# @llazyemail/render-template

## 0.3.1

### Patch Changes

- a4f2ec5: Fix rendering of a part whose id is `__proto__`, so its HTML is passed to `compose` instead of being lost (#54).
- 1a4bd94: Add explicit `.js` extensions to relative imports and re-exports so published TypeScript declarations work with `moduleResolution: nodenext` as well as `bundler`.

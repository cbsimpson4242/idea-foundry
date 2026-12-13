// Elements of the page shell (index.html) that main.js and the modules split out of it share.
const $ = (selector) => document.querySelector(selector);
export const status = $('#status');
export const container = $('#viewport');

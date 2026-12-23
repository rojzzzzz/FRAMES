// The logo README.md and DESIGN.md show; every other image under docs/ is taken for a screenshot.
const logo = 'docs/brand/frames-logo.png';

export const findDocsImages = (paths: string[]) => paths.filter(path => /^docs\/.*\.(png|jpe?g|webp|gif)$/i.test(path) && path !== logo);

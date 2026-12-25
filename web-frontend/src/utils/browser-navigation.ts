/** Leaving the app for another site, such as returning to an app after connecting it; replaced in tests. */
export const browserNavigation = {
  assign: (url: string) => window.location.assign(url),
};

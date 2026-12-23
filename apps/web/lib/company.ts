// career pages run on workday put the employer's internal entity number in front of its name, like "100 Intel Corporation".
// that number is dropped, but only for workday links, since "100 Thieves" and "84 Lumber" are real names
export function tidyCompany(company: string | null | undefined, url: string | null | undefined): string | null {
  const name = company?.trim();
  if (!name) return null;
  const workday = /(^|\.)(myworkdayjobs|myworkdaysite|workday)\.com$/i.test(hostOf(url));
  return workday ? name.replace(/^\d{1,5}\s+(?=[A-Za-z])/, "") : name;
}

// the site a link points at, empty when it is not a link
function hostOf(url: string | null | undefined): string {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return "";
  }
}

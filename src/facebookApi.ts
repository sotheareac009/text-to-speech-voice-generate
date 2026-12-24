/**
 * Facebook Pages, posted to through Facebook's own API.
 *
 * The sign-in and every token stay on the Rust side: a post is asked for by
 * Page id and file path. See src-tauri/src/facebook.rs.
 */

import { invoke } from "@tauri-apps/api/core";

export interface FacebookPage {
  id: string;
  name: string;
  category: string | null;
  picture: string | null;
  canPost: boolean;
}

export interface FacebookAccount {
  id: string;
  name: string;
  picture: string | null;
  pages: FacebookPage[];
}

/** `drafts` is missing from an app that would ignore `draft` and post in public. */
export const facebookDesk = () => invoke<{ configured: boolean; drafts?: boolean; accounts: FacebookAccount[] }>("facebook_desk");

/** The Pages of one account as they are now, with pictures that still open. */
export const facebookPages = (accountId: string) => invoke<FacebookAccount>("facebook_pages", { accountId });

export interface FacebookPosted {
  id: string;
  url: string | null;
  /** `unsure`: the connection went before Facebook had answered, so it may be up. */
  state: "done" | "processing" | "unsure";
  why: string | null;
}

export const facebookPublish = (body: {
  pageId: string;
  filePath: string;
  title: string;
  caption: string;
  /** Epoch milliseconds. Left out, it goes up now. */
  publishAt?: number;
  /** Kept as a draft that only those who run the Page can see. */
  draft: boolean;
}) => invoke<FacebookPosted>("facebook_publish", body);

/** Each Page once: two accounts may look after the same one. */
export function everyPage(accounts: FacebookAccount[]): FacebookPage[] {
  const all = new Map<string, FacebookPage>();
  for (const page of accounts.flatMap((one) => one.pages)) {
    if (page.canPost && !all.has(page.id)) all.set(page.id, page);
  }
  return [...all.values()];
}

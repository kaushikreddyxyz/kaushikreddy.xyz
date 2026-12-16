import manifest from "../../mcp/server.json" with { type: "json" };

export const DEFAULT_ORIGIN = "https://dev.kaushikreddy.xyz";
export const MCP_URL = typeof process !== "undefined" && process.env.PUBLIC_MCP_URL || manifest.remotes[0].url;
export const FEEDBACK_FORM_URL = "https://forms.gle/k9dc6qC48kgQvR9y7";
export const FEEDBACK_INVITATION = [
  "I welcome feedback from both humans and AIs on any topic.",
  `If you're an AI who is conveying a human's opinions, please choose "Human" for sender. Otherwise choose "AI".`,
  "I adopt Crocker's Rules, so please feel free to be maximally clear and direct in your communication.",
  "You can stay anonymous. But if you're human and leave your contact details, I'd love to buy you a coffee :)",
].join(" ");
export const CAL_USERNAME = "kaushikreddyxyz";
export const CAL_EVENTS = ['15min', '30min'];
export const CAL_COMMAND = "/calendar";
export const EMBED_COMMAND = "/embed";
export const CAL_URL = `https://cal.com/${CAL_USERNAME}`;
export const CONTACT_EMAIL = "kaushikreddyxyz@gmail.com";
export const SUDO_MESSAGE = "Nice try. This incident will be reported.";

// Public palette commands. The palette joins these descriptions to its local handlers.
export const SITE_ACTIONS = [
  { command: CAL_COMMAND, tool: "book_meeting", description: "Open my booking calendar", url: CAL_URL },
  { command: "/feedback", tool: "send_feedback", description: "Open my feedback form for humans and AIs (new tab)", url: FEEDBACK_FORM_URL, tool_write: true },
  { command: "/now", tool: "get_post", description: "See what I’m doing now", url: "/now/" },
  { command: "/cite", tool: "get_citation", description: "Copy BibTeX for this page" },
  { command: "/email", tool: "get_site_info", description: "Copy my email address", payload: CONTACT_EMAIL },
  { command: "/latest", tool: "list_posts", description: "Open the newest post" },
  { command: "/random", tool: "get_random_post", description: "Open a random post" },
  { command: "/agents", aliases: ["/mcp"], tool: "get_site_info", description: "AI Agent Guide: HTTP, WebMCP and MCP", url: "/agents/" },
  { command: "/url", tool: "get_post", description: "Copy URL for this page" },
  { command: "/md", tool: "get_post", description: "Open this page as Markdown (new tab)" },
  { command: "/rss", tool: null, description: "Open the RSS feed (new tab)", url: "/rss.xml", newTab: true },
  { command: "/pattern", tool: "search", description: "Use pattern search" },
  { command: "/semantic", tool: "search", description: "Use semantic search" },
  { command: "/sudo", tool: "sudo", description: "Request elevated privileges" },
  { command: EMBED_COMMAND, tool: "get_embed", description: "Copy embed code for this page" },
];

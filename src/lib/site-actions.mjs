// Single source of truth for the site's action surface — consumed by the
// human palette (search.ts), the build (dist/actions.json), and the MCP
// worker (list_site_actions). Names/URLs live HERE so the human and
// agent surfaces cannot drift.
export const MCP_URL = "https://mcp.kaushikreddy.xyz";
export const FEEDBACK_FORM_URL = "https://forms.gle/k9dc6qC48kgQvR9y7";
export const CAL_USERNAME = "kaushikreddyxyz";
export const CAL_COMMAND = "/calendar";
export const EMBED_COMMAND = "/embed";
export const CAL_URL = `https://cal.com/${CAL_USERNAME}`;
export const CONTACT_EMAIL = "kaushikreddyxyz@gmail.com";

// The parity map: each human palette command and its MCP equivalent.
export const SITE_ACTIONS = [
  { command: CAL_COMMAND, tool: "book_meeting", description: "Open the booking calendar (Cal.com)", url: CAL_URL },
  { command: "/feedback", tool: "send_feedback", description: "Send anonymous feedback (form asks: human or AI?)", url: FEEDBACK_FORM_URL },
  { command: "/cite", tool: "get_citation", description: "BibTeX citation for a post" },
  { command: EMBED_COMMAND, tool: null, description: "Copy iframe embed code for a page" },
  { command: "/md", tool: "get_post", description: "Raw Markdown of a post" },
  { command: "/email", tool: null, description: "Copy contact email", payload: CONTACT_EMAIL },
  { command: "/mcp", tool: null, description: "MCP endpoint for AI agents", url: MCP_URL },
];

import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site, url }) => new Response(`<?xml version="1.0" encoding="UTF-8"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>Kaushik Reddy</ShortName>
  <Description>Search Kaushik Reddy’s writing, notes, and research</Description>
  <InputEncoding>UTF-8</InputEncoding>
  <Url type="text/html" method="get" template="${import.meta.env.DEV ? url.origin : site!.origin}/search/?q={searchTerms}"/>
</OpenSearchDescription>`, { headers: { 'Content-Type': 'application/opensearchdescription+xml; charset=utf-8' } });

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript.js';
import 'prismjs/components/prism-bash.js';
import 'prismjs/components/prism-json.js';
import 'prismjs/components/prism-yaml.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(scriptDirectory, '..');
const postsDirectory = path.resolve(siteRoot, '../../notes/release/posts');
const outputDirectory = path.resolve(siteRoot, 'src/assets/blog');
const outputFile = path.join(outputDirectory, 'posts.json');
const latestOutputFile = path.join(outputDirectory, 'latest.json');

function parseFrontmatter(raw) {
  if (!raw.startsWith('---\n')) {
    return { metadata: {}, body: raw };
  }
  const endIndex = raw.indexOf('\n---', 4);
  if (endIndex === -1) {
    return { metadata: {}, body: raw };
  }
  const headerBlock = raw.slice(4, endIndex);
  const body = raw.slice(endIndex + 4).replace(/^\r?\n/, '');
  const metadata = {};
  for (const line of headerBlock.split(/\r?\n/)) {
    const colonIndex = line.indexOf(':');
    if (colonIndex > 0) {
      const key = line.slice(0, colonIndex).trim();
      const value = line.slice(colonIndex + 1).trim().replace(/^['"]|['"]$/g, '');
      metadata[key] = value;
    }
  }
  return { metadata, body };
}

function readGitDate(filePath) {
  try {
    const result = execFileSync('git', ['log', '--follow', '--diff-filter=A', '--format=%cI', '--', filePath], {
      cwd: siteRoot,
      encoding: 'utf8'
    }).trim();
    if (result) {
      return result.split('\n').pop();
    }
    const fallback = execFileSync('git', ['log', '-1', '--format=%cI', '--', filePath], {
      cwd: siteRoot,
      encoding: 'utf8'
    }).trim();
    return fallback || undefined;
  } catch {
    return undefined;
  }
}

function parseVersionKey(slug) {
  const match = slug.match(/^(\d+)\.(\d+)/);
  if (!match) {
    return -1;
  }
  return Number.parseInt(match[1], 10) * 1000 + Number.parseInt(match[2], 10);
}

function decodeEntities(text) {
  return text
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function buildBlog() {
  const entries = await fs.readdir(postsDirectory);
  const markdownFiles = entries.filter(entry => entry.endsWith('.md'));

  const posts = [];

  for (const fileName of markdownFiles) {
    const fullPath = path.join(postsDirectory, fileName);
    const slug = fileName.replace(/\.md$/, '');
    const raw = await fs.readFile(fullPath, 'utf8');
    const { metadata, body } = parseFrontmatter(raw);

    let title = metadata.title;
    let content = body;

    const leadingHeadingMatch = content.match(/^#\s+(.+)\r?\n+/);
    if (!title) {
      if (leadingHeadingMatch) {
        title = leadingHeadingMatch[1].trim();
        content = content.slice(leadingHeadingMatch[0].length);
      } else {
        title = slug;
      }
    } else if (leadingHeadingMatch && leadingHeadingMatch[1].trim().toLowerCase() === title.trim().toLowerCase()) {
      content = content.slice(leadingHeadingMatch[0].length);
    }

    const headings = [];
    const usedIds = new Set();

    const marked = new Marked({
      renderer: {
        heading({ tokens, depth }) {
          const innerHtml = this.parser.parseInline(tokens);
          const plainText = decodeEntities(innerHtml.replace(/<[^>]+>/g, '').trim());
          const baseSlug = slugify(plainText) || `section-${headings.length + 1}`;
          let id = baseSlug;
          let suffix = 2;
          while (usedIds.has(id)) {
            id = `${baseSlug}-${suffix++}`;
          }
          usedIds.add(id);
          if (depth === 1 && plainText.toLowerCase() === title.trim().toLowerCase()) {
            return '';
          }
          if (depth === 2 || depth === 3) {
            headings.push({ id, text: plainText, level: depth });
          }
          return `<h${depth} id="${id}">${innerHtml}</h${depth}>\n`;
        },
        code({ text, lang }) {
          const language = (lang || 'typescript').trim().toLowerCase();
          const grammar = Prism.languages[language];
          const escaped = text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          const highlighted = grammar ? Prism.highlight(text, grammar, language) : escaped;
          return `<figure><figcaption class="code">${language}</figcaption><pre><code class="language-${language}">${highlighted}</code></pre></figure>\n`;
        }
      }
    });

    const html = await marked.parse(content);
    const published = metadata.date || readGitDate(fullPath) || '';
    const author = metadata.author || 'ArcSine';
    const tagline = metadata.tagline || '';

    posts.push({
      slug,
      title,
      tagline,
      published,
      author,
      headings,
      html,
      versionKey: parseVersionKey(slug)
    });
  }

  posts.sort((left, right) => {
    if (left.versionKey !== right.versionKey) {
      return right.versionKey - left.versionKey;
    }
    return right.slug.localeCompare(left.slug);
  });

  const payload = posts.map(({ versionKey: _ignored, ...rest }) => rest);
  await fs.mkdir(outputDirectory, { recursive: true });
  await fs.writeFile(outputFile, JSON.stringify(payload), 'utf8');
  if (payload.length > 0) {
    const { slug, title, tagline, published } = payload[0];
    await fs.writeFile(latestOutputFile, JSON.stringify({ slug, title, tagline, published }), 'utf8');
  }
  console.log(`Built ${payload.length} blog posts -> ${path.relative(siteRoot, outputFile)}`);
}

await buildBlog();

import fs from "node:fs";
import path from "node:path";
function parseFrontmatter(text) {
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!match)
        return { attrs: {}, body: text };
    const attrs = {};
    for (const line of match[1].split(/\r?\n/)) {
        const entry = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (!entry)
            continue;
        let value = entry[2].trim();
        if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
            try {
                value = JSON.parse(value);
            }
            catch {
                value = value.slice(1, -1);
            }
        }
        else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
            value = value.slice(1, -1);
        }
        attrs[entry[1]] = value;
    }
    return { attrs, body: text.slice(match[0].length).replace(/^\r?\n+/, "") };
}
/** Read the bundled skills/*\/SKILL.md files for plugin skill registration. */
export function loadBundledSkills(skillsDir) {
    if (!fs.existsSync(skillsDir))
        return [];
    const skills = [];
    for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
        if (!entry.isDirectory())
            continue;
        const skillFile = path.join(skillsDir, entry.name, "SKILL.md");
        if (!fs.existsSync(skillFile))
            continue;
        const text = fs.readFileSync(skillFile, "utf8");
        const { attrs, body } = parseFrontmatter(text);
        const name = attrs.name ?? entry.name;
        skills.push({
            id: name,
            name,
            description: attrs.description ?? "",
            path: path.resolve(skillFile),
            content: body,
        });
    }
    return skills.sort((a, b) => a.name.localeCompare(b.name));
}
//# sourceMappingURL=skills.js.map
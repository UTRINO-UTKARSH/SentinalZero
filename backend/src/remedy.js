// How to fix one package: the right command or file change for its ecosystem, and for how it is
// installed (direct, dev-only, or pulled in by another package).
//   r: scan result { name, version, ecosystem, direct, dev, via, ref, latest }
//   target: the safe version to move to (null = no fixed release yet)
//   malicious: the installed version is malware
// -> { kind, title, command, snippet, note }

export function remediation(r, target, { malicious = false } = {}) {
  const indirect = r.direct === false
  const parent = r.via || null

  if (!target) {
    return {
      kind: malicious ? 'remove' : 'no-fix',
      title: malicious ? 'Remove this version now' : 'No fixed release yet',
      command: null,
      snippet: null,
      note: malicious
        ? `This release is malicious and no clean version is published. Remove ${r.name}${parent ? ` (pulled in by ${parent})` : ''}, rotate any secrets the build machine or app could reach, and reinstall from a lockfile made before the compromise.`
        : `No patched version exists. Reduce exposure: remove or replace ${r.name}${parent ? ` (via ${parent})` : ''}, or block the vulnerable feature until a fix ships.`,
    }
  }

  const to = target
  switch (r.ecosystem) {
    case 'npm': {
      if (indirect) {
        return {
          kind: 'override',
          title: `Upgrade ${parent ?? 'the parent package'}, or override ${r.name} to ${to}`,
          command: parent ? `npm install ${parent}@latest` : null,
          snippet: `// package.json\n"overrides": {\n  "${r.name}": "${to}"\n}`,
          note: `${r.name} is an indirect dependency${parent ? ` of ${parent}` : ''}. Installing it directly would not change the copy your other packages use. Prefer upgrading ${parent ?? 'the package that requires it'}; if that release still pins the old version, add the override above and run npm install.`,
        }
      }
      return {
        kind: 'upgrade',
        title: `Upgrade to ${to}`,
        command: `npm install ${r.name}@${to} --save-exact${r.dev ? ' --save-dev' : ''}`,
        snippet: null,
        note: r.dev ? 'Dev dependency: it does not ship to users, but it runs on developer machines and CI.' : null,
      }
    }
    case 'pypi':
      return {
        kind: 'upgrade',
        title: `Upgrade to ${to}`,
        command: `pip install "${r.name}==${to}"`,
        snippet: `# requirements.txt\n${r.name}==${to}\n\n# Poetry: poetry add "${r.name}@${to}"\n# Pipenv: pipenv install "${r.name}==${to}"`,
        note: indirect ? `Indirect dependency: pin it in your requirements/constraints file, or upgrade the package that requires it.` : null,
      }
    case 'maven': {
      const [groupId, artifactId] = r.name.split(':')
      return {
        kind: 'upgrade',
        title: `Upgrade to ${to}`,
        command: null,
        snippet: `<!-- pom.xml -->\n<dependency>\n  <groupId>${groupId}</groupId>\n  <artifactId>${artifactId}</artifactId>\n  <version>${to}</version>\n</dependency>`,
        note: 'If the version comes from a parent POM or BOM, override it in <dependencyManagement> instead.',
      }
    }
    case 'go':
      return {
        kind: 'upgrade',
        title: `Upgrade to v${to.replace(/^v/, '')}`,
        command: `go get ${r.name}@v${to.replace(/^v/, '')} && go mod tidy`,
        snippet: null,
        note: indirect ? 'Indirect module: go get still works and records the minimum version in go.mod.' : null,
      }
    case 'cargo':
      return {
        kind: 'upgrade',
        title: `Upgrade to ${to}`,
        command: `cargo update -p ${r.name} --precise ${to}`,
        snippet: null,
        note: 'If Cargo.toml requires an older range, raise it there first.',
      }
    case 'actions':
      return {
        kind: 'pin',
        title: `Move to ${to} and pin it to a commit SHA`,
        command: null,
        snippet: `# .github/workflows/*.yml\n- uses: ${r.name}@<full commit SHA of v${to.replace(/^v/, '')}>  # v${to.replace(/^v/, '')}`,
        note: 'Look up the commit SHA of the fixed tag on GitHub and pin to it: a tag can be moved to malicious code, a SHA cannot.',
      }
    default:
      return { kind: 'upgrade', title: `Upgrade to ${to}`, command: null, snippet: null, note: null }
  }
}

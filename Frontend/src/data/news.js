// SAMPLE community signals, standing in for the Scrapingdog feed until the backend exists.
// They summarise real 2025 npm incidents, but titles/snippets are paraphrased and the links
// are searches, not the original posts. Everything here is shown in the UI with a "Sample" tag.

export const communitySamples = [
  {
    id: 's-1',
    source: 'GitHub',
    title: 'chalk 5.6.1 and debug 4.4.2 ship obfuscated code that targets crypto wallets',
    snippet: 'Issue reports a minified payload that hooks window.ethereum and rewrites transaction recipients. Maintainer account suspected compromised.',
    url: 'https://github.com/search?q=chalk+5.6.1+malware&type=issues',
    time: '2025-09-08T13:42:00Z',
  },
  {
    id: 's-2',
    source: 'X',
    title: 'Popular npm maintainer phished: ~18 packages republished with a crypto-clipper',
    snippet: 'Thread lists affected packages including chalk, debug, ansi-styles and strip-ansi. Advises pinning and checking lockfiles now.',
    url: 'https://x.com/search?q=chalk%20debug%20npm%20compromised',
    time: '2025-09-08T14:20:00Z',
  },
  {
    id: 's-3',
    source: 'Reddit',
    title: 'PSA: pin chalk / debug and rebuild, malicious versions were live for ~2 hours',
    snippet: 'Discussion in r/javascript on which versions are affected and how to purge cached bundles from CDNs.',
    url: 'https://www.reddit.com/search/?q=chalk%20debug%20compromised',
    time: '2025-09-08T15:05:00Z',
  },
  {
    id: 's-4',
    source: 'Reddit',
    title: '"Only chalk 4.x is affected, 5.x is safe"',
    snippet: 'Comment claiming the 5.x line is unaffected. Contradicted by the npm registry diff and higher-credibility sources.',
    url: 'https://www.reddit.com/search/?q=chalk%205.x%20safe',
    time: '2025-09-08T15:20:00Z',
    contested: true,
  },
  {
    id: 's-5',
    source: 'Blog',
    title: 'Inside the npm crypto-clipper: how the payload swaps wallet addresses',
    snippet: 'Security write-up walking through how the injected code intercepts fetch/XHR responses and replaces addresses with look-alikes.',
    url: 'https://www.google.com/search?q=npm+chalk+debug+crypto+clipper+analysis',
    time: '2025-09-08T16:10:00Z',
  },
  {
    id: 's-6',
    source: 'GitHub',
    title: 'Self-replicating worm spreading through npm packages, stealing CI tokens',
    snippet: 'Reports of compromised packages that harvest npm and GitHub tokens, then publish infected versions of the victim\'s own packages.',
    url: 'https://github.com/search?q=npm+worm+token+stealing&type=issues',
    time: '2025-09-16T09:30:00Z',
  },
  {
    id: 's-7',
    source: 'Blog',
    title: 'Nx build packages compromised to exfiltrate developer secrets',
    snippet: 'Malicious Nx versions ran a post-install script that searched for credentials and wallet files, abusing local AI CLIs to do it.',
    url: 'https://www.google.com/search?q=nx+npm+compromise+s1ngularity',
    time: '2025-08-27T12:00:00Z',
  },
  {
    id: 's-8',
    source: 'X',
    title: 'eslint-config-prettier versions published with a stolen npm token',
    snippet: 'Maintainer confirms phishing; malicious versions dropped a Windows payload via an install script.',
    url: 'https://x.com/search?q=eslint-config-prettier%20compromised',
    time: '2025-07-18T20:00:00Z',
  },
].map((s) => ({ ...s, live: false }))

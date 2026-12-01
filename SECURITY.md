# Security

Tabfolio runs entirely inside the browser profile. Its pages cannot make network
requests (`connect-src 'none'`), it loads no remote code, and it stores only what you
save: tab URLs, titles, pin state and workspace names.

## Reporting a vulnerability

Please do not open a public issue for security problems. Email the maintainer at the
address on the GitHub profile, or use GitHub's private vulnerability reporting on this
repository. You will get an acknowledgement within a week.

## Scope

- Anything that lets a web page read or change Tabfolio's data.
- Anything that makes Tabfolio load, request or leak a page you did not select.
- Anything that corrupts saved layouts or backups.

---
title: Portscan Lite
summary: A tiny defensive tool that audits which ports a machine exposes.
date: 2026-12-20
repo: https://github.com/paologazzola/pagaia-portscan-lite
licence: MIT
tags: [security, cli]
status: active
---

Portscan Lite lists the ports that **your own** machine exposes, so you can close what you do not need.

## Usage

```sh
portscan-lite --self <host>
```

It runs the `--self` check and prints a [report](https://example.org/report?a=1&b=2).

- Fast: one pass.
- Safe: *defensive only*.

1. Install it.
2. Run it.

> Only scan machines you own.

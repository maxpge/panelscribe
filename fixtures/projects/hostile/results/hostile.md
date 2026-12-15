---
id: hostile
title: "<img src=x onerror=window.__pwned=8>"
figures: [hostile]
status: draft
key_message: "<script>window.__pwned = 25</script>"
todo:
  - text: "<img src=x onerror=window.__pwned=26>"
    done: false
---

<script>window.__pwned = 1</script>

Raw inline: <img src=x onerror="window.__pwned=2"> and <svg onload="window.__pwned=3"></svg>. A frame: <iframe src="javascript:window.__pwned=4"></iframe>. See @fig:hostile.

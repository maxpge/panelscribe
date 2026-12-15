## Raw HTML

<script>window.__pwned = 1</script>

Raw inline: <img src=x onerror="window.__pwned=2"> and <svg onload="window.__pwned=3"></svg>. A frame: <iframe src="javascript:window.__pwned=4"></iframe>. An image from the network: ![tracker](https://example.org/tracker.png).

## Links

Links: [a](javascript:window.__pwned=5), [b](<data:text/html,\<script\>window.__pwned=9\</script\>>), <javascript:alert(1)> and [c](vbscript:x).

## Math

Math: $\href{javascript:window.__pwned=6}{x}$, $\url{javascript:x}$, $\htmlClass{ps-shell}{x}$ and $\includegraphics{https://example.org/x.png}$.

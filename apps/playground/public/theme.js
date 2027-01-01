// Sets the theme before the first paint, so there's no flash. Its own file because the pages allow no inline scripts.
if (matchMedia("(prefers-color-scheme: dark)").matches) document.documentElement.classList.add("dark");

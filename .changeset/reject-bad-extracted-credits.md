---
"@app/website": patch
---

Stop importing junk credits from the dubbing extraction. A voice actor that is a placeholder (`null`, `Inconnu`, `不明`, `?`, ...), a character or role written where the name goes, a name with digits, slashes or parentheses, or a character copied into both name fields is now skipped instead of creating a voice actor. HTML entities left in names (`Aur&eacute;lia`) are decoded. A placeholder character such as "unknown", "inconnu" or "non créditée" is dropped while the credit is kept. The extraction prompt now says the same.

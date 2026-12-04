"""Contiguous sentence and numbered-paragraph boundaries in original corpus text."""
import re


def unit_ranges(text):
    # Newlines and sentence boundaries yield complete, contiguous source quotes.
    # A long unpunctuated unit is left intact; the packer may skip it.
    marker_start = None
    for match in re.finditer(r".+?(?:[.!?](?=\s|$)|(?=\n)|$)", text):
        raw = match.group()
        start = match.start() + len(raw) - len(raw.lstrip())
        end = match.end() - len(raw) + len(raw.rstrip())
        if start >= end:
            continue
        if re.fullmatch(r"\d+[.)]", raw.strip()):
            if marker_start is None:
                marker_start = start
            continue
        yield marker_start if marker_start is not None else start, end
        marker_start = None

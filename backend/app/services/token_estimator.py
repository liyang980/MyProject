"""简易 Token 估算：中文按字、英文按词加权，用于粗略长度控制。"""

import re


def estimate_tokens(text: str) -> int:
    chinese_chars = len(re.findall(r"[\u4e00-\u9fff]", text))
    latin_words = len(re.findall(r"[A-Za-z0-9_]+", text))
    other_chars = max(0, len(text) - chinese_chars)
    return int(chinese_chars * 1.2 + latin_words * 1.3 + other_chars * 0.25)

from gen_mstudio.muse_voices import parse_podcast_turns, split_tts_chunks


def test_podcast_labels_ab_and_host_guest():
    turns = parse_podcast_turns("A: Xin chào\nB: Chào bạn\nHost: Hôm nay nói gì?\nGuest: Về AI")
    assert [t["speaker"] for t in turns] == [1, 2, 1, 2]
    assert turns[0]["text"] == "Xin chào"
    assert turns[3]["text"] == "Về AI"


def test_podcast_custom_names_map_first_two():
    turns = parse_podcast_turns("Nam: Một\nLan: Hai\nNam: Ba")
    assert [t["speaker"] for t in turns] == [1, 2, 1]


def test_podcast_unlabeled_alternates():
    turns = parse_podcast_turns("Dòng một\nDòng hai\n\nDòng ba")
    assert [t["speaker"] for t in turns] == [1, 2, 1]
    assert turns[2]["text"] == "Dòng ba"


def test_podcast_sentence_with_colon_not_treated_as_label():
    turns = parse_podcast_turns("A: Lưu ý quan trọng. Thời gian: 10 phút")
    assert len(turns) == 1 and turns[0]["speaker"] == 1


def test_split_tts_chunks_respects_limit():
    text = ("Câu thử nghiệm dài. " * 400).strip()
    chunks = split_tts_chunks(text, max_chars=500)
    assert len(chunks) > 1
    assert all(len(c) <= 500 for c in chunks)
    assert "".join(chunks).replace(" ", "") == text.replace(" ", "")

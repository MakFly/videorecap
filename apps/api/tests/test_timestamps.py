from videorecap.pipeline.timestamps import format_stamp, snap_stamps, transcript_stamps

TRANSCRIPT = "[00:00] intro\n[31:29] branches\n[31:32] process\n[75:12] late\n"


def test_format_stamp_pads_minutes_and_keeps_minutes_above_59():
    assert format_stamp(0) == "[00:00]"
    assert format_stamp(75 * 60 + 12) == "[75:12]"


def test_a_rounded_stamp_moves_to_the_previous_transcript_line():
    known = transcript_stamps(TRANSCRIPT)
    assert snap_stamps("- [31:31] deux branches", known) == "- [31:29] deux branches"


def test_known_stamps_stay_a_stamp_before_the_first_line_goes_to_the_first_line():
    known = transcript_stamps("[00:05] a\n[00:09] b\n")
    assert snap_stamps("[00:09] et [00:01]", known) == "[00:09] et [00:05]"

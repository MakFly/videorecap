from videorecap.config import DEFAULT_SETTINGS, load_settings, parse_settings, save_settings


def test_unknown_keys_and_wrong_types_fall_back_to_the_defaults():
    s = parse_settings(
        {"engine": "openai", "effort": "max", "localContextTokens": 12, "apiKey": "x"}
    )
    assert s == DEFAULT_SETTINGS
    assert "apiKey" not in s.dump()


def test_settings_survive_a_reload():
    save_settings({"engine": "local", "localUrl": "http://127.0.0.1:1234/v1/", "localModel": "m"})
    s = load_settings()
    assert s.engine == "local"
    assert s.local_url == "http://127.0.0.1:1234/v1"

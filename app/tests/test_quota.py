import pytest

from gen_mstudio.quota import quota_state


@pytest.mark.parametrize('facts, expected', [
    ({'weekly_percent': 100, 'topup_percent': 10, 'topup_left': 900}, False),
    ({'weekly_percent': 20, 'topup_left': 0}, False),
    ({'weekly_percent': 100, 'topup_left': 0}, True),
    ({'weekly_percent': 95, 'topup_percent': 95}, True),
    ({'weekly_percent': 95, 'topup_left': 95, 'topup_total': 100}, False),
    ({'weekly_percent': 100}, None),
    ({'quota_percent': 100}, None),
    ({'weekly_percent': 'bad', 'topup_left': 0}, None),
    ({'quota_exhausted': True}, True),
    ({}, None),
])
def test_quota_preserves_unknown_and_requires_both_buckets(facts, expected):
    actual = quota_state(facts, 90)
    assert actual['blocked'] is expected
    assert all(actual['source'][key] == value for key, value in facts.items())

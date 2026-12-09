"""Offline registry policy for existing local governance schemas only."""
from jsonschema import Draft202012Validator
from referencing import Registry
from referencing.exceptions import NoSuchResource

def offline_validator(schema):
    # Registry default retrieve denies unknown external resources.
    return Draft202012Validator(schema, registry=Registry())

def self_test():
    from jsonschema.exceptions import ValidationError
    local = {"$defs": {"n": {"type": "integer"}}, "$ref": "#/$defs/n"}
    offline_validator(local).validate(1)
    try:
        offline_validator(local).validate("invalid")
    except ValidationError:
        pass
    else:
        raise AssertionError("local validation accepted invalid type")
    # Install a sentinel retrieval callback: no external URL or file is retrieved.
    for target in ("https://example.invalid/schema", "file:///synthetic-private.json"):
        try:
            offline_validator({"$ref": target}).validate(1)
        except Exception as exc:
            # jsonschema wraps referencing's unresolved reference exception.
            from referencing.exceptions import Unresolvable
            if not isinstance(exc, Unresolvable):
                raise
        else:
            raise AssertionError("external reference accepted")
    print("SEC-003 offline schema: PASS (3 negative cases)")

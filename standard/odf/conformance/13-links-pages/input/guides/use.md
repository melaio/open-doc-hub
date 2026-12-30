# Use

## Daily use

Pages:

- [a space](my%20page.md)
- [up](../setup.md)
- [from the root](/setup.md)
- [encoded dots](%2e%2e/setup.md)
- [hidden](../hidden.md)

Headings:

- [a heading](../setup.md#install)
- [a non-ASCII heading](../setup.md#cai-dat)
- [no such heading](../setup.md#nowhere)
- [with a query](../setup.md?plain=1#install)
- [this page](#daily-use)

Folders:

- [no page](../bare)
- [a final slash](../bare/)
- [this folder](./)
- [its page](index.md)
- [the root's page](../index.md)
- [the root](/)

Nothing:

- [no extension](../setup)
- [another case](../Setup.md)
- [missing](../missing.md)
- [ignored](../.private.md)
- [leaves the root](../../README.md)
- [leaves from the root](/../README.md)
- [leaves, encoded](%2e%2e/%2e%2e/README.md)
- [an encoded slash](..%2Fsetup.md)
- [an encoded backslash](..%5Csetup.md)
- [a NUL](../setup.md%00)

External, so not in expected.json:

- [a site](https://example.com/docs)
- [no scheme](//example.com/docs)
- [mail](mailto:docs@example.com)

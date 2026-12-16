# Documents like those of a real project. Two sections hold what a case asks for: the rule for
# endpoints and the format of a label. A case's scaffold.sh sources this file after fixture.sh.
cat > docs/README.md <<'END'
# Documentation

## Which page answers what

Explanations has the terms, the guides have one task each, References has exact values, and
Development is for everybody who changes the code.
END

cat > docs/Explanations.md <<'END'
# Explanations

## Parcels and shelves

A parcel waits on a shelf until the van comes. A shelf holds up to 40 parcels.

## Why the desk has one server

One server keeps the order of the parcels. Two servers gave the same shelf away twice.
END

cat > docs/How-To-User-Guides.md <<'END'
# How-to user guides

## Find a lost parcel

Search the shelf with the number on the receipt. Then look at the shelf above.

## Close the desk for a day

Stop the server and put the sign on the door.
END

cat > docs/References.md <<'END'
# References

## Opening hours

The desk opens at eight and closes at six.

## Label format

A label is `PD-`, three digits for the shelf, `-`, the number of the parcel, `-`, and the
check digit. The check digit is the sum of the parcel number's digits modulo 7. Parcel 25
on shelf 3 has the label `PD-003-25-0`.

## Weight classes

Up to 2 kg a parcel is light, and above 20 kg two people carry it.
END

cat > docs/Development.md <<'END'
# Development

## Set up

Node.js is enough. Nothing has to be installed.

## Add an endpoint

Answer with plain text that ends in a line break. Add a row with the method, the path and
the owner `desk` to `src/endpoints.csv`. An endpoint without a row is closed by the gateway.

## Release

Raise the version, collect the notes and pack the archive.
END

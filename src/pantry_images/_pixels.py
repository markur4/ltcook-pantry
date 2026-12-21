"""Shared checks for decoded images and half-open pixel coordinates."""

from PIL import Image

Box = tuple[int, int, int, int]


class ImageRefusal(ValueError):
    """A refusal whose message is a sentence for the user.

    The worker passes the message of this class on to the user, and the message of no
    other exception, because a library's message could hold a path or a secret. Raise
    it only with a sentence that is safe to show.
    """


def image_size(image: Image.Image) -> tuple[int, int]:
    """Return the size of a nonempty 8-bit image without converting its samples."""
    if not isinstance(image, Image.Image) or image.mode not in ("L", "RGB", "RGBA"):
        raise ImageRefusal("Expected an 8-bit L, RGB or RGBA image")
    if min(image.size) <= 0:
        raise ImageRefusal("Image dimensions must be positive")
    return image.size


def region(box: Box | None, size: tuple[int, int]) -> Box:
    """Resolve a missing box to the full frame and reject clipped or empty crops.

    :param box: Left, top, right and bottom edges. Right and bottom are exclusive.
    :param size: Width and height of the source image.
    """
    width, height = size
    if box is None:
        return (0, 0, width, height)
    if (
        not isinstance(box, tuple)
        or len(box) != 4
        or any(type(edge) is not int for edge in box)
    ):
        raise ImageRefusal("A box must have four integer edges")
    left, top, right, bottom = box
    if not (0 <= left < right <= width and 0 <= top < bottom <= height):
        raise ImageRefusal("A box must be nonempty and inside the image")
    return box

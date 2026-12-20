"""Shared checks for decoded images and half-open pixel coordinates."""

from PIL import Image

Box = tuple[int, int, int, int]


def image_size(image: Image.Image) -> tuple[int, int]:
    """Return the size of a nonempty 8-bit image without converting its samples."""
    if not isinstance(image, Image.Image) or image.mode not in ("L", "RGB", "RGBA"):
        raise ValueError("Expected an 8-bit L, RGB or RGBA image")
    if min(image.size) <= 0:
        raise ValueError("Image dimensions must be positive")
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
        raise ValueError("A box must have four integer edges")
    left, top, right, bottom = box
    if not (0 <= left < right <= width and 0 <= top < bottom <= height):
        raise ValueError("A box must be nonempty and inside the image")
    return box

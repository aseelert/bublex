"""The single settings row (id 1) of a settings table, created on first use.

Two requests of the first page load can both find the table empty. The one that is slower to insert then gets the
row of the other instead of an error (#195, #248)."""
from typing import Callable, Type, TypeVar

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

Row = TypeVar("Row")


def get_or_create(db: Session, model: Type[Row], build: Callable[[], Row]) -> Row:
    """Call this before other changes in the session: losing the race rolls the session back."""
    row = db.query(model).filter(model.id == 1).first()
    if row is not None:
        return row
    row = build()
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return db.query(model).filter(model.id == 1).one()
    db.refresh(row)
    return row

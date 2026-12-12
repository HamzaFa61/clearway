from django.conf import settings
from django.http import FileResponse, Http404, HttpRequest
from django.urls import include, path, re_path


def spa_index(_request: HttpRequest) -> FileResponse:
    """Serve the built React app for any non-API path (client-side routing)."""
    index = settings.FRONTEND_DIST / "index.html"
    if not index.exists():
        raise Http404("Frontend not built")
    return FileResponse(index.open("rb"), content_type="text/html")


urlpatterns = [
    path("api/", include("trips.urls")),
    re_path(r"^(?!api/).*$", spa_index),
]

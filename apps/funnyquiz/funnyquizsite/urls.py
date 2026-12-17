from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("funnyquiz/admin/", admin.site.urls),
    path("funnyquiz/", include("funnyquiz.urls")),
]

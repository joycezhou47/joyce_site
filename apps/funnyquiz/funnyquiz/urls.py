from django.urls import path
from . import views

app_name = "funnyquiz"
urlpatterns = [
    path("", views.quizList, name="quiz_index"),
    path("<str:quiz_url>/", views.quizWelcome, name="quiz_welcome"),
    path("<str:quiz_url>/result/", views.quizResult, name="quiz_result"),
]

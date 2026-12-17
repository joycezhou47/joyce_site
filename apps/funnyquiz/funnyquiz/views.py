import random

from django.db.models import F
from django.shortcuts import get_object_or_404, render

from .models import Answer, Quiz, Quizstate


def _parse_int_cookie(request, name, default=0):
    raw = request.COOKIES.get(name, str(default))
    try:
        return int(raw)
    except (TypeError, ValueError):
        return default


def quizList(request):
    query = request.GET.get("query", "").strip()
    quizes = Quiz.objects.all()
    if query:
        quizes = quizes.filter(QuizName__icontains=query)
    context = {"quizes": quizes}
    return render(request, "funnyquiz/quiz_list.html", context)


def quizWelcome(request, quiz_url):
    cur_quiz = get_object_or_404(Quiz, QuizUrl=quiz_url)
    last_feedback = None
    prev_question_id = None

    if request.method == "POST":
        time_clicked = _parse_int_cookie(request, "clicked", default=0)
        answer_id_selected = request.POST.get("answer", "")
        prev_raw = request.POST.get("prev_question", "")
        if prev_raw.isdigit():
            prev_question_id = int(prev_raw)

        if answer_id_selected.isdigit():
            answer_selected = get_object_or_404(
                Answer,
                pk=int(answer_id_selected),
                ParentQuestion__Quiz=cur_quiz,
            )
            if answer_selected.IsCorrectAnswer:
                time_clicked += 1
                last_feedback = "correct"
            else:
                last_feedback = "wrong"
    else:
        time_clicked = 0
        state, _ = Quizstate.objects.get_or_create(Quiz=cur_quiz)
        Quizstate.objects.filter(pk=state.pk).update(VisitorCount=F("VisitorCount") + 1)

    questions = list(cur_quiz.question_set.prefetch_related("answer_set").all())
    if len(questions) > 1 and prev_question_id is not None:
        pool = [q for q in questions if q.pk != prev_question_id] or questions
        next_question = random.choice(pool)
    elif questions:
        next_question = random.choice(questions)
    else:
        next_question = None

    context = {
        "cur_quiz": cur_quiz,
        "time_clicked": time_clicked,
        "this_question": next_question,
        "last_feedback": last_feedback,
    }
    response = render(request, "funnyquiz/quiz_welcome.html", context)
    response.set_cookie(
        "clicked",
        str(time_clicked),
        path="/funnyquiz/",
        samesite="Lax",
        secure=request.is_secure(),
    )
    return response


def quizResult(request, quiz_url):
    cur_quiz = get_object_or_404(Quiz, QuizUrl=quiz_url)
    time_clicked = _parse_int_cookie(request, "clicked", default=0)
    state, _ = Quizstate.objects.get_or_create(Quiz=cur_quiz)
    if request.method == "POST":
        Quizstate.objects.filter(pk=state.pk).update(CompletionCount=F("CompletionCount") + 1)
        state.refresh_from_db()

    context = {
        "cur_quiz": cur_quiz,
        "cur_quizstate": state,
        "time_clicked": time_clicked,
    }
    return render(request, "funnyquiz/quiz_result.html", context)
